// Canonical preview URL formatting, split out of `./client.ts` for its
// file-size budget and re-exported there so importers are unchanged.

import type { PreviewConfigResponse } from "./types.ts";

/**
 * Format the canonical preview URL for a run. Mirrors server-side
 * `formatPreviewUrl` (`src/preview/launch/index.ts`) so the displayed URL
 * matches where the login handshake actually redirects:
 *
 *   - path mode      → `<preview-origin>/p/<runId>/`: `config.host` (or the
 *                       current `window.location.origin`) with `config.port`
 *                       swapped in — the dedicated preview listener's own
 *                       origin (warren-3f8a).
 *   - subdomain mode → `https://run-<runId>.<host>/` (host always set in
 *                       this mode; boot rejects subdomain without host).
 */
export function formatPreviewUrl(
	runId: string,
	config: PreviewConfigResponse,
	origin: string,
): string {
	if (config.mode === "path") {
		const base = new URL(config.host !== null ? `https://${config.host}` : origin);
		if (config.port !== null) base.port = String(config.port);
		return `${base.origin}/p/${encodeURIComponent(runId)}/`;
	}
	const host = config.host ?? "";
	return `https://run-${encodeURIComponent(runId)}.${host}/`;
}
