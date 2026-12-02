/**
 * Opt-in `X-Forwarded-Proto` trust for a TLS-terminating reverse proxy.
 *
 * Behind a proxy that terminates TLS (Tailscale Serve, Caddy, an Ingress),
 * `Bun.serve` sees plain HTTP, so `request.url` — and every URL derived
 * from `ctx.url.origin`, such as the GitHub App manifest's `redirect_url`
 * and `setup_url` — carries `http://` even though the browser reached
 * warren over `https://`. GitHub then redirects to an origin that does not
 * answer HTTP.
 *
 * With `WARREN_TRUST_FORWARDED_PROTO` on, the listener rewrites the scheme
 * of each incoming request to the proxy's `X-Forwarded-Proto` value before
 * routing. Only the scheme changes: the proxy already forwards the public
 * `Host`. The header is client-forgeable when nothing sits in front of
 * warren, so this stays OFF by default and an operator turns it on only
 * when every request arrives through a proxy that sets the header.
 */

export const WARREN_TRUST_FORWARDED_PROTO_ENV = "WARREN_TRUST_FORWARDED_PROTO" as const;

/**
 * Return `request` with its URL scheme replaced by the first
 * `X-Forwarded-Proto` value. Returns the same object when the header is
 * absent, names an unsupported scheme, or already matches.
 */
export function applyForwardedProto(request: Request): Request {
	const raw = request.headers.get("x-forwarded-proto");
	if (raw === null) return request;
	const proto = raw.split(",")[0]?.trim().toLowerCase();
	if (proto !== "https" && proto !== "http") return request;
	const url = new URL(request.url);
	if (url.protocol === `${proto}:`) return request;
	url.protocol = `${proto}:`;
	return new Request(url, request);
}
