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
# Only clean a directory this invocation successfully created.
trap 'rm -rf -- "$1"' EXIT
# The private parent guards the export. COPY must retain access for UID 1000.
umask 022
git archive "$revision" Dockerfile .dockerignore package.json bun.lock bunfig.toml tsconfig.json src \
  deploy/docker/Dockerfile.workspace-init deploy/upcloud/dev/fixture.sh | tar -xf - -C "$1"
# The control-plane Git source has no marker or writable refs. File transport
# avoids local-clone hard links to an image layer owned by root.
cat >> "$1/Dockerfile" <<'DOCKER'

RUN mkdir /fixtures && sh deploy/upcloud/dev/fixture.sh /fixtures/warren.git \
 && rm -r /fixtures/warren.git/synthetic-worker \
 && chmod -R a+rX,a-w /fixtures \
 && git config --system --add safe.directory /fixtures/warren.git \
 && git config --system url.file:///fixtures/warren.git.insteadOf fake://synthetic/fixture
DOCKER
for file in Dockerfile deploy/docker/Dockerfile.workspace-init; do
  printf '\nUSER 1000:1000\n' >> "$1/$file"
done
trap - EXIT
printf 'Prepared control and workspace-init inputs from %s\n' "$revision"
