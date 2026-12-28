# A private CONNECT proxy for one interactive worker

Warren stays on its original host. The [interactive worker](interactive-worker.md) can use a disposable forward proxy for outbound TLS while retaining the existing relay callback. The ordinary fixture has no proxy route. No component here enrolls a device, creates a worker or grants dispatch.

## What the proxy checks

The operator resolves three absolute IPv4 names from [Claude Code network configuration](https://code.claude.com/docs/en/network-config). The proxy accepts only these authorities on port 443.

- `api.anthropic.com`
- `platform.claude.com`
- `claude.ai`

Use the owner's separate browser for browser steps. Neither arbitrary browser destinations nor update servers are approved. If a supported sign-in requires something else, stop and review the change. Never disable certificate validation.

The proxy listens on IPv4 TCP 3128. It accepts HTTP/1.1 CONNECT with an exact lowercase hostname and explicit port, matching Host, and optionally one Proxy-Connection field with keep-alive or close. It rejects credentials and other fields. A 200 acknowledges the local request only. The proxy then checks the visible TLS ClientHello server name against the request before dialing a numeric address pinned for that host. It passes the original bytes through unchanged. Claude Code must authenticate the server. There is no certificate installation, TLS termination, HTTP content inspection or traffic logging.

This is a routing control for a trusted, verified client. An authenticated application, encrypted payload, second hostname on a shared address or hidden inner name cannot be identified reliably by observing SNI. Do not authorize arbitrary clients or treat this as data loss prevention. All containers in the worker Pod share the network path. The interactive stage alone receives the proxy URL. Host administrators and node traffic require separate controls.

A connection can consume at most 8 KiB of headers and 64 KiB of TLS preface. Each of the header, hello and dial phases has a ten-second deadline. At most 32 handlers can run at once. Either direction closing ends the tunnel. All connections and the listener expire together, even during an active session.

## Review offline

Run from the repository root with installed dependencies, Python 3.13 on Linux, OpenSSL, Bun and Docker. The container suites use isolated loopback connections. Acquire and verify the pinned base separately before disconnected builds.

```sh
bun scripts/uks/egress/check-worker.ts
bash scripts/uks/egress/smoke.sh
```

The smoke test builds a disposable image, runs the parser, transport and policy tests, and checks refusal and silent logs on the running image. The worker check compares both rendered contracts using synthetic inputs. Neither proves live isolation or login. Repeat an isolated native pre-login test for the selected Claude Code binary and proxy digest. Route the API pin to a local TLS fixture inside a disconnected network, require the expected SNI, refusal of an untrusted certificate and denial of a non-provider CONNECT. Never record the terminal.

## Prepare a separately authorized run

1. Complete the [worker prerequisites](interactive-worker.md#qualify-before-live-use), including consent, hosting terms, included usage and disabled paid overflow. Verify clocks, non-root restrictions, node support for Strict supplemental groups, absence of workload injection and exclusive control of namespaces, labels, identities and networking. Keep dispatch locked. Review, sign and qualify the private Linux amd64 proxy image separately using only Dockerfile, snapshot.py, tunnel.py and proxy.py from the [recipe](../scripts/uks/egress/). Check the exact digest, reader permissions and authenticated pulls. No existing registry exception is assumed.
2. Verify effective [NetworkPolicy](https://kubernetes.io/docs/concepts/services-networking/network-policies/) behavior with disposable equivalent Pods before relying on these rules. Policies are additive and translation can change which IP is observed. In particular some plugins exclude Pod IPs from ipBlock. Inspect actual addresses before and after translation, node-local paths, dual-stack behavior, metadata, DNS, host routing, meshes and any broader policies. Require denial from the wrong namespace with the right label and the right namespace with a wrong label. Verify worker denial of direct Internet, other Pods, alternate ports and DNS. Require denial of other names, wrong SNI, private addresses and direct DNS from the proxy. Verify only the proxy path and original callback work for the worker, and only pinned TLS endpoints for the proxy. Do not widen rules to compensate for a failed test.
3. Use a new approved run ID, a trusted resolver and a private directory. The lookup below makes external DNS requests on the operator host. The renderer reads the reviewed snapshot from stdin without network access. Set IMAGE to the verified `ghcr.io/<owner>/warren-egress@sha256:<digest>` and use exactly one reserved slot, `proxy-pull-a` or `proxy-pull-b`.

```sh
umask 077
python3 -IB scripts/uks/egress/prepare.py lookup "$RUN" > pins.json
# Inspect all returned addresses, run ID and issuance time before rendering.
python3 -IB scripts/uks/egress/prepare.py render "$IMAGE" proxy-pull-a < pins.json > plan.json
```

Check the entire answer set against approved provider addresses, local routing and provider-specific special addresses. Check the [IANA special-purpose ranges](https://www.iana.org/assignments/iana-ipv4-special-registry/iana-ipv4-special-registry.xhtml) even when they are globally reachable. A globally routable classification alone cannot establish ownership. Reject ambiguous results, unexpected changes or a snapshot that cannot be trusted for this window. The resolver interface does not supply TTLs. The immutable plan expires 900 seconds from issuance, including setup. Never extend a timestamp or substitute another address. There is no DNS refresh or upstream proxy fallback.

## Install only under live approval

1. Review the inert JSON envelope. Create the new `namespace` only if unused. Record its UID and all subsequent owned UIDs. Install both `policies` first, deny then tunnel, and verify enforcement before creating the Pod. Allow only the intended worker in `warren-external-workers` with this exact run label, and only TCP 443 to the reviewed /32 destinations. Block label spoofing and additional workloads. Install the scoped pull Secret in this namespace only. Check admission and actual limits. Never apply the envelope as a batch.
2. Create `pod` once. There is no Service. Confirm the running Pod UID, start time, digest, node, address, no restarts, effective controls and remaining lifetime. Keep the worker quota at zero and creation closed. Verify that the admitted startup probe uses the exact local exec command in the rendered plan and that the proxy container reports started and ready. The kubelet runs this loopback check inside the proxy Pod. It requires neither a worker Pod nor operator exec access. It proves only that the local listener accepted a TCP connection. Keep cross-Pod qualification in the separate equivalent environment from step 2 above. Bind the proxy’s private IPv4 address to `interactive.proxyIp` before generating worker policy and link scope. Require the same UID and IP throughout. A reused Pod IP is unsafe. While the hold remains closed, verify the worker rule has one TCP 3128 destination peer combining the exact `warren-egress-<run suffix>` namespace and the full `warren.io/run-id` Pod label. Separate peers would allow either match. Confirm the proxy is the only matching Pod and the original callback rule is unchanged. A successful live worker connection can only be observed after separate authorization.
3. Before dispatch require **at least 660 seconds** until snapshot expiry and enough remaining Pod lifetime for the 600-second worker plus 60 seconds of scheduling margin. Recheck clocks, ownership, policies and expiration. Stop if the margin is lost. Follow the separate one-shot authorization and immediate relock in the worker guide. Supervise until exit. Expiry, replacement, stale evidence, policy drift or a login or billing surprise ends the attempt. Close access and reconcile the original run before any new attempt.
4. Keep dispatch locked. Revoke the worker route, end the session and confirm worker cleanup under the relay procedure. Remove only the confirmed proxy Pod by UID, verify termination, then remove the run's pull Secret and policies. Verify an otherwise empty, exclusively owned namespace before removing it. Confirm denial and absence of residual access. On partial failure or uncertain ownership preserve evidence, stop and escalate. Automatic listener expiry does not delete resources.
