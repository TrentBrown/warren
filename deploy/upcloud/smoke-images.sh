#!/usr/bin/env bash
# Local only. Build the committed tree, including none of the operator's
# ignored inputs. Never run the push helper, which also prunes shared caches.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
docker_cmd=(docker)
if [[ $# == 1 && $1 == --sudo ]]; then
  docker_cmd=(sudo -n docker)
elif [[ $# != 0 ]]; then
  echo "usage: smoke-images.sh [--sudo]" >&2
  exit 2
fi

revision=$(git rev-parse --verify 'HEAD^{commit}')
work=$(mktemp -d)
owned=()
cleanup() {
  local rc=$?
  trap - EXIT
  for tag in "${owned[@]}"; do
    if ! existing=$("${docker_cmd[@]}" image ls --quiet --no-trunc "$tag"); then
      rc=1
    elif [[ -n "$existing" ]]; then
      "${docker_cmd[@]}" image rm "$tag" --no-prune >/dev/null || rc=1
    fi
  done
  rm -rf -- "$work" || rc=1
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 1' INT TERM

mkdir "$work/source"
git archive "$revision" | tar -xf - -C "$work/source"
suffix=$(basename "$work" | tr '[:upper:]' '[:lower:]')
images=(warren warren-agent warren-workspace-init)
files=(Dockerfile deploy/docker/Dockerfile.agent deploy/docker/Dockerfile.workspace-init)
tags=()
for name in "${images[@]}"; do
  tag="warren-smoke/$name:$suffix"
  existing=$("${docker_cmd[@]}" image ls --quiet --no-trunc "$tag")
  if [[ -n "$existing" ]]; then
    echo "Refusing to replace an existing smoke tag" >&2
    exit 1
  fi
  tags+=("$tag")
done

for i in "${!images[@]}"; do
  echo "Building ${images[i]} at $revision"
  tag=${tags[i]}
  # Keep the resulting image distinct from earlier untagged builds.
  # Never collect untagged parents when removing our disposable tag.
  owned+=("$tag")
  "${docker_cmd[@]}" build --platform linux/amd64 --load -f "$work/source/${files[i]}" -t "$tag" --label "io.warren.smoke=$suffix" "$work/source"
done

run=("${docker_cmd[@]}" run --rm --pull=never --platform linux/amd64 --user 1000:1000 --network none -e HOME=/tmp --entrypoint sh)
"${run[@]}" "${tags[0]}" -ec '
  test "$(id -u)" = 1000
  warren serve --help >/tmp/help
  grep -q "warren serve" /tmp/help
'
echo "Server CLI passed"
"${run[@]}" "${tags[1]}" -ec '
  test "$(id -u)" = 1000
  test -r /app/src/runtime/k8s/agent-entrypoint.ts
  bun --version
  git --version
  claude --version
'
echo "Agent tools passed"
"${run[@]}" "${tags[2]}" -ec '
  test "$(id -u)" = 1000
  git init -q -b main /tmp/origin
  echo pilot >/tmp/origin/example
  git -C /tmp/origin add example
  git -C /tmp/origin -c user.name=pilot -c user.email=pilot@example.invalid commit -qm fixture
  export WARREN_REPO_URL=file:///tmp/origin WARREN_BASE_BRANCH=main
  export WARREN_BRANCH=warren/pilot WARREN_WORKSPACE_PATH=/tmp/workspace
  bun run workspace:init
  test "$(git -C /tmp/workspace branch --show-current)" = warren/pilot
  test "$(cat /tmp/workspace/example)" = pilot
'
echo "Workspace initialization passed"
