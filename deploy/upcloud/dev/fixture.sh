#!/bin/sh
# One-shot bootstrap on a new private volume as the intended fixture owner.
set -eu
umask 077
if [ "$#" != 1 ] || [ "${1#/}" = "$1" ]; then
  echo "Expected one absolute path to a new bare fixture" >&2
  exit 2
fi
repo=$1
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
mkdir -- "$repo"
# Refuse existing fixtures before arming cleanup. Never remove prior claims.
trap 'rm -rf -- "$repo"' EXIT
export GIT_AUTHOR_DATE=2001-01-01T00:00:00Z GIT_COMMITTER_DATE=2001-01-01T00:00:00Z
export GIT_AUTHOR_NAME=Synthetic GIT_AUTHOR_EMAIL=fixture@example.invalid
export GIT_COMMITTER_NAME="$GIT_AUTHOR_NAME" GIT_COMMITTER_EMAIL="$GIT_AUTHOR_EMAIL"
git init --quiet --bare --object-format=sha1 -b main "$repo"
cd "$repo"
mode=$(printf 'success\n' | git hash-object -w --stdin)
tree=$(printf '100644 blob %s\tsynthetic-mode\n' "$mode" | git mktree)
commit=$(git commit-tree "$tree" -m fixture)
git update-ref refs/heads/main "$commit"
mkdir synthetic-worker
printf 'disposable\n' > synthetic-worker/enabled
trap - EXIT
