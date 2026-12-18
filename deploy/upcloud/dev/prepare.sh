#!/usr/bin/env bash
# Export a private, new Docker context. No builder, registry or account calls.
set -euo pipefail
umask 077
if [[ $# != 1 || $1 != /* ]]; then
  echo 'Expected one absolute path to a new build directory' >&2
  exit 2
fi
cd "$(dirname "${BASH_SOURCE[0]}")/../../.."
revision=$(git rev-parse --verify 'HEAD^{commit}')
mkdir -- "$1"
# The private parent guards the export. COPY must retain access for UID 1000.
umask 022
git archive "$revision" Dockerfile .dockerignore package.json bun.lock bunfig.toml tsconfig.json src \
  deploy/docker/Dockerfile.workspace-init | tar -xf - -C "$1"
printf '\nRUN git config --system url./fixtures/warren.git.insteadOf fake://synthetic/fixture\n' >> "$1/Dockerfile"
for file in Dockerfile deploy/docker/Dockerfile.workspace-init; do
  printf '\nUSER 1000:1000\n' >> "$1/$file"
done
printf 'Prepared control and workspace-init inputs from %s\n' "$revision"
