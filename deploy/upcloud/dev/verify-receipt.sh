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
run=$2
ref=refs/heads/$3
base=$4
if [[ $3 == main || $3 == -* ]] || ! git check-ref-format "$ref"; then
  echo 'Expected a valid run branch distinct from main' >&2
  exit 2
fi
refuse() {
  echo "Receipt verification failed for $1" >&2
  exit 1
}
cd -- "$1"
[[ $(git rev-parse --is-bare-repository) == true ]] || refuse 'bare repository'
[[ -d synthetic-worker/$run && ! -L synthetic-worker && ! -L synthetic-worker/$run ]] || refuse 'run claim'
[[ -f synthetic-worker/enabled && ! -L synthetic-worker/enabled ]] || refuse 'fixture marker'
printf 'disposable\n' | cmp - synthetic-worker/enabled >&2 || refuse 'marker bytes'
[[ $(git show-ref --hash --verify refs/heads/main) == "$base" ]] || refuse 'immutable main'
head=$(git show-ref --hash --verify "$ref") || refuse 'pushed branch'
[[ $(git rev-list --parents -1 "$head") == "$head $base" ]] || refuse 'sole parent'
path=synthetic-receipt.txt
[[ $(git ls-tree "$head" -- "$path") == "100644 blob "* ]] || refuse 'tracked root file'
git cat-file blob "$head:$path" | cmp - <(printf 'completed %s\n' "$run") >&2 || refuse 'receipt bytes'
printf 'Verified claim, parent and receipt for %s at %s\n' "$run" "$head"
