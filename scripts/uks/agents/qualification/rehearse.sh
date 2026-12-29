#!/bin/sh
# Build and exercise this checkout in one local operation. No registry or UKS job.
set -eu
umask 077
if [ "$#" -ne 5 ] || [ "$5" != --confirm-synthetic-release ]; then
    echo 'Usage: sh rehearse.sh LOCAL_BASE BASE_ID STATE CODEX --confirm-synthetic-release' >&2
    echo 'Accept Chromium without its internal sandbox for the fixed worker fixture and release only its checked synthetic local Git result.' >&2
    exit 2
fi
q=$(dirname "$0")
build=$(mktemp -d)
trap 'rm -rf -- "$build"' EXIT
local_docker() {
    env -i PATH="$PATH" docker "$@"
}
check_base() {
    test "$(local_docker image inspect --format '{{.Id}}' -- "$1")" = "$2"
}
check_base "$1" "$2"
python3 -IB "$q/package_check.py" "$build/context"
image=$(local_docker build --quiet --no-cache --network=none --pull=false \
    --build-arg "QUALIFIED_BASE=$1" "$build/context")
check_base "$1" "$2"
python3 -IB "$q/qualify.py" --state "$3" --codex "$4" --local-image "$image" "$5"
