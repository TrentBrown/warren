#!/usr/bin/env bash
# warren#19 red runs (rubric R8, R9, R10). Builds throwaway trees from git
# archives, links this checkout's node_modules, and shows that:
#   - the race harness fails at least 10 of 200 runs on the old client.ts;
#   - each test in src/db/client.close.test.ts fails on the code it guards:
#     old client.ts (close test, lock test), the fix without the forced
#     collection retry (unreferenced-statement test), and the fix with the
#     old pragma order (lock test).
# Exits 0 only when every expected red run is red for the expected reason.
set -euo pipefail

REPO=$(git rev-parse --show-toplevel)
BASE=9f23be5b5ea98f8b6b77e93d908d8c8c54039cd0
EVID=docs/issues/tb-event-backfill/evidence
WORK=$(mktemp -d "${TMPDIR:-/tmp}/warren-19-red.XXXXXX")
trap 'rm -rf "$WORK"' EXIT

make_tree() { # name revision
	mkdir -p "$WORK/$1"
	git -C "$REPO" archive "$2" | tar -x -C "$WORK/$1"
	ln -s "$REPO/node_modules" "$WORK/$1/node_modules"
	mkdir -p "$WORK/$1/$EVID"
	cp "$REPO/$EVID"/*.ts "$WORK/$1/$EVID/"
	cp "$REPO/src/db/client.close.test.ts" "$WORK/$1/src/db/client.close.test.ts"
}

expect_red() { # tree test-name-regex expected-text
	local out
	if out=$(cd "$WORK/$1" && bun test src/db/client.close.test.ts -t "$2" 2>&1); then
		echo "NOT RED: $1 / $2"
		exit 1
	fi
	if ! grep -q -- "$3" <<<"$out"; then
		echo "RED FOR ANOTHER REASON: $1 / $2"
		tail -30 <<<"$out"
		exit 1
	fi
	echo "red as expected: [$1] $2 ($3)"
}

make_tree old "$BASE"
make_tree no-gc-retry HEAD
make_tree old-pragma-order HEAD

python3 - "$WORK" <<'EOF'
import sys
work = sys.argv[1]
def edit(tree, old, new):
    path = f"{work}/{tree}/src/db/client.ts"
    text = open(path).read()
    assert old in text, (tree, old)
    open(path, "w").write(text.replace(old, new))
edit("no-gc-retry",
     "\t\tif (tryCloseNow(raw)) return;\n\t\tBun.gc(true);\n\t\tif (!tryCloseNow(raw)) raw.close(false);",
     "\t\tif (!tryCloseNow(raw)) raw.close(false);")
edit("old-pragma-order",
     '\traw.exec("PRAGMA busy_timeout = 5000");\n\tif (!inMemory) {\n\t\traw.exec("PRAGMA journal_mode = WAL");\n\t\traw.exec("PRAGMA synchronous = NORMAL");\n\t}',
     '\tif (!inMemory) {\n\t\traw.exec("PRAGMA journal_mode = WAL");\n\t\traw.exec("PRAGMA synchronous = NORMAL");\n\t}\n\traw.exec("PRAGMA busy_timeout = 5000");')
EOF

expect_red old "finishes the close before it resolves" "Expected: 0"
expect_red old "waits for a lock another process holds briefly" "database is locked"
expect_red no-gc-retry "still finishes when an unreferenced statement" "Expected: 0"
expect_red old-pragma-order "waits for a lock another process holds briefly" "database is locked"

(cd "$WORK/old" && bun "$EVID/race.ts" 200 --min-fails 10)
echo "red runs: all as expected"
