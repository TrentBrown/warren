#!/usr/bin/env bash
# Exercise the image under production-like restrictions with no network or account.
set -euo pipefail
cd "$(dirname "$0")"
umask 077
tmp=$(mktemp -d)
tag="warren-review-test:${tmp##*.}"
id=""
cleanup() {
  if [[ "${id:-}" =~ ^[a-f0-9]{64}$ ]]; then docker rm -f "$id" >/dev/null; fi
  if [[ -s "$tmp/image" ]]; then docker image rm "$tag" >/dev/null; fi
  rm -rf "$tmp"
}
trap cleanup EXIT
mkdir "$tmp/build"
cp Dockerfile review.py provider.py packet.py "$tmp/build"
cat > "$tmp/build/claude" <<'PY'
#!/usr/local/bin/python3 -I
import os, sys, json
assert os.getuid()==os.getgid()==1000
assert "TASK_SHA256" not in os.environ
args=sys.argv[1:]
if args==["auth","login","--claudeai"]:
    assert all(os.isatty(i) for i in range(3))
    print("test login")
elif args==["auth","status","--json"]:
    print(json.dumps(dict(loggedIn=True,authMethod="claude.ai",subscriptionType="max",apiProvider="firstParty")))
elif args!=["auth","logout"]:
    assert args[0]=="--print" and "test question" in sys.stdin.read()
    print(json.dumps(dict(type="result",subtype="success",is_error=False,result="test answer")))
PY
sha=$(sha256sum "$tmp/build/claude" | cut -d' ' -f1)
docker build --load --network none --platform linux/amd64 --iidfile "$tmp/image" \
  --build-arg CLAUDE_SHA256="$sha" -t "$tag" "$tmp/build"
run=run_123456789abc
uid=12345678-1234-4321-8765-123456789abc
printf '%s\n' '{"commit":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","files":{"review.txt":"test source"},"question":"test question","run":"run_123456789abc","version":1}' > "$tmp/packet"
digest=$(sha256sum "$tmp/packet" | cut -d' ' -f1)
id=$(docker run -d --network none --read-only --tmpfs /tmp:rw,nosuid,nodev,size=256m \
  --cap-drop ALL --security-opt no-new-privileges \
  -e TASK_RUN="$run" -e TASK_UID="$uid" -e TASK_SHA256="$digest" -e HTTPS_PROXY=http://10.0.0.10:3128 "$tag")
[[ "$id" =~ ^[a-f0-9]{64}$ ]]
for i in {1..30}; do
  if docker exec "$id" test -d /tmp/review/home; then break; fi
  sleep .1
done
timeout 20 script -qec "docker exec -it $id /usr/local/bin/python3 -IB /opt/review.py login $run $uid $digest" /dev/null </dev/null >"$tmp/login"
grep -q 'test login' "$tmp/login"
timeout 20 docker exec -i "$id" /usr/local/bin/python3 -IB /opt/review.py submit "$run" "$uid" "$digest" \
  --approve-once-disclosure-terms-included-no-overflow <"$tmp/packet" >"$tmp/result"
grep -q '"untrustedAnswer":"test answer"' "$tmp/result"
test "$(timeout 10 docker wait "$id")" = 0
test -z "$(docker logs "$id" 2>&1)"
echo 'Private review image check passed'
