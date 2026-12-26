#!/usr/bin/env bash
# Build the actual recipe with a local double. No provider binary or credentials.
set -euo pipefail
cd "$(dirname "$0")"
context=$(mktemp -d)
tag="warren-interactive-test:${context##*.}"
cleanup() {
  if [[ -s "$context/id" ]]; then docker rm -f "$(cat "$context/id")" >/dev/null; fi
  if [[ -s "$context/image" ]]; then docker image rm "$tag" >/dev/null; fi
  rm -rf "$context"
}
trap cleanup EXIT
mkdir "$context/src"
cp Dockerfile session.py "$context/src"
cat > "$context/src/claude" <<'PY'
#!/usr/local/bin/python3 -I
import os,sys
from pathlib import Path
assert os.getuid()==os.getgid()==1000
assert all(os.isatty(i) for i in range(3))
assert sys.argv[1:]==["--restricted","--strict-mcp-config","--tools","Write"]
assert Path.cwd()==Path("/tmp/native/task")
assert not list(Path.home().iterdir())
assert "TASK_RUN" not in os.environ and "TASK_UID" not in os.environ
Path("answer.txt").write_bytes(b"cba987654321\n")
print("fixture completed")
PY
sha=$(sha256sum "$context/src/claude" | cut -d' ' -f1)
docker build --load --platform linux/amd64 --network none --iidfile "$context/image" \
  --build-arg CLAUDE_SHA256="$sha" -t "$tag" "$context/src"
uid=12345678-1234-4321-8765-123456789abc
start=$(date +%s)
id=$(docker run -d --network none --read-only --tmpfs /tmp:rw,nosuid,nodev,size=256m \
  --cap-drop ALL --security-opt no-new-privileges --cidfile "$context/id" \
  -e TASK_RUN=run_123456789abc -e TASK_UID="$uid" -e HTTPS_PROXY=http://10.0.0.10:3128 "$tag")
[[ "$id" =~ ^[a-f0-9]{64}$ ]]
for i in {1..30}; do
  if docker exec "$id" test -d /tmp/native/home; then break; fi
  sleep .1
done
timeout 20 script -qec "docker exec -it $id /usr/local/bin/python3 -IB /opt/session.py open run_123456789abc $uid $start" /dev/null </dev/null | tee "$context/terminal"
grep -q 'fixture completed' "$context/terminal"
test "$(timeout 10 docker wait "$id")" = 0
test -z "$(docker logs "$id" 2>&1)"
echo 'PASS image build, private terminal, launcher exit, PID 1 completion and empty logs'
