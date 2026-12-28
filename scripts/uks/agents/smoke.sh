#!/usr/bin/env bash
# No accounts or model calls. Only test stand-ins enter this build context.
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
tag="warren-agents-test:$(basename "$tmp")"
cleanup() {
    if test -f "$tmp/built"; then docker image rm "$tag" >/dev/null; fi
    rm -rf "$tmp"
}
trap cleanup EXIT
cp Dockerfile worker.py native.py wire.py "$tmp/"
cat > "$tmp/claude" <<'FAKE'
#!/usr/local/bin/python3 -I
import sys, os, json
from pathlib import Path
assert os.getuid()==1000
args=sys.argv[1:]
if args == ["auth","status","--json"]:
    print(json.dumps(dict(loggedIn=True, authMethod="claude.ai", apiProvider="firstParty", subscriptionType="max")))
elif args == ["login","status"]:
    print("Logged in using ChatGPT", file=sys.stderr)
elif "logout" in args:
    Path("/session/logout").touch()
else:
    assert all(os.isatty(i) for i in range(3))
    if "--" in args:
        assert args[-1].startswith("update fixture")
        assert Path("fixture").read_text()=="base"
        Path("fixture").write_text("done")
        print("Follow up?", flush=True)
        assert input()=="continue"
FAKE
cp "$tmp/claude" "$tmp/codex"
hash=$(sha256sum "$tmp/claude" | cut -d ' ' -f1)
docker build --network none -t "$tag" --build-arg CLAUDE_SHA256="$hash" --build-arg CODEX_SHA256="$hash" "$tmp"
touch "$tmp/built"
for provider in claude codex; do
    docker run --rm -i --network none --cap-drop ALL --read-only \
        --security-opt no-new-privileges --tmpfs /session:uid=1000,gid=1000,mode=0700 \
        --tmpfs /workspace:uid=1000,gid=1000,mode=0700 --tmpfs /tmp \
        -e POD_UID=offline -e PROVIDER="$provider" -e HTTPS_PROXY=http://10.1.1.1:3128 \
        "$tag" python3 -IB - <<'TEST'
import os, pty, signal, subprocess, sys, hashlib
sys.path.insert(0, "/opt")
from wire import encode, decode, unframe
signal.alarm(20)
cmd=[sys.executable,"-IB","/opt/worker.py"]
data=b"update fixture\0"+encode({"fixture":(0o644,b"base")})
os.environ["PACKET"]=hashlib.sha256(data).hexdigest()
assert subprocess.check_output(cmd+["load","offline"],input=data)==b"READY offline\n"
pid,fd=pty.fork()
if not pid:
    os.execv(cmd[0],cmd+["open","offline"])
for cue,reply in [(b"Type SEND", b"SEND\n"),(b"Follow up?",b"continue\n")]:
    seen=b""
    while cue not in seen:
        seen+=os.read(fd,4096)
    os.write(fd,reply)
assert os.waitpid(pid,0)[1]==0 and os.path.isfile("/session/logout")
out=subprocess.check_output(cmd+["save","offline"])
assert decode(unframe(out))=={"fixture":(0o644,b"done")}
TEST
done
