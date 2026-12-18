#!/bin/sh
# Both images need byte-identical Git history for the disposable project.
set -eu
repo=$1
export GIT_AUTHOR_DATE=2001-01-01T00:00:00Z GIT_COMMITTER_DATE=2001-01-01T00:00:00Z
git init --quiet --object-format=sha1 -b main "$repo"
printf '%s\n' 'Synthetic workspace' > "$repo/README.md"
git -C "$repo" add README.md
git -C "$repo" -c user.name=Synthetic -c user.email=fixture@example.invalid commit -qm fixture
git config --file "$2" "url.file://$repo.insteadOf" fake://synthetic/fixture
git config --file "$2" --add safe.directory "$repo"
