#!/usr/bin/env bash
# From the repository root. No registry push, host port or provider connection.
set -euo pipefail
src=scripts/uks/egress
dir=$(mktemp -d)
tag=warren-egress:check-$(basename "$dir" | tr '[:upper:]' '[:lower:]')
cleanup() {
  if [[ -s "$dir/id" ]]; then docker rm -f "$(cat "$dir/id")" >/dev/null; fi
  docker image rm "$tag" >/dev/null 2>&1 || true
  rm -rf "$dir"
}
trap cleanup EXIT
cp "$src"/{Dockerfile,snapshot.py,tunnel.py,proxy.py} "$dir/"
docker build --network none --load -t "$tag" "$dir"
flags=(--read-only --cap-drop ALL --security-opt no-new-privileges --network none)
# Run the public tests against the shipped interpreter and OpenSSL.
for suite in test_plan test_proxy; do
  docker run --rm "${flags[@]}" --tmpfs /tmp:rw,nosuid,nodev,size=16m \
    -v "$PWD/$src:/tests:ro" --entrypoint python3 "$tag" -IB "/tests/$suite.py"
done
pins='{"api.anthropic.com":["1.1.1.1"],"platform.claude.com":["1.1.1.1"],"claude.ai":["1.1.1.1"]}'
snapshot="{\"runId\":\"run_123456789abc\",\"issued\":$(date +%s),\"pins\":$pins}"
id=$(docker run -d "${flags[@]}" --cidfile "$dir/id" -e SNAPSHOT="$snapshot" "$tag")
timeout 15 docker exec -i "$id" python3 -IB - <<'PY'
import os, socket, ssl, time
assert os.getuid()==os.getgid()==1000
for _ in range(40):
    try:
        conn=socket.create_connection(("127.0.0.1",3128),timeout=2)
        break
    except ConnectionRefusedError:
        time.sleep(0.1)
else:
    raise SystemExit("proxy did not start")
with conn:
    conn.sendall(b"CONNECT example.org:443 HTTP/1.1\r\nHost: example.org:443\r\n\r\n")
    assert conn.recv(256).startswith(b"HTTP/1.1 403 ")
# Non-ASCII SNI can raise inside the interpreter before our callback runs.
# Refuse it without leaking the malformed name to the container logs.
outgoing = ssl.MemoryBIO()
client = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT).wrap_bio(
    ssl.MemoryBIO(), outgoing, server_hostname="api.anthropic.com")
try:
    client.do_handshake()
except ssl.SSLWantReadError:
    pass
hello = outgoing.read()
assert b"api.anthropic.com" in hello
with socket.create_connection(("127.0.0.1",3128), timeout=3) as conn:
    conn.sendall(b"CONNECT api.anthropic.com:443 HTTP/1.1\r\nHost: api.anthropic.com:443\r\n\r\n")
    assert conn.recv(256).startswith(b"HTTP/1.1 200 ")
    conn.sendall(hello.replace(b"api.anthropic.com", b"\xffpi.anthropic.com"))
    assert conn.recv(1) == b""
PY
# Exercise the same local exec startup probe as the restricted Pod.
timeout 25 docker exec "$id" /usr/local/bin/python3 -IB -c "import socket; socket.create_connection(('127.0.0.1',3128),timeout=1).close()"
test -z "$(docker logs "$id" 2>&1)" || { echo "Unexpected proxy log output"; exit 1; }
test "$(docker inspect -f '{{.State.Running}}' "$id")" = true
echo 'PASS restricted image, offline suites, live listener refusal and silent logs'
